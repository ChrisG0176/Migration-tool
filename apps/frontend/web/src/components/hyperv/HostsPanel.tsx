'use client';

import { Fragment, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { deleteHost, hypervKeys, listHosts, type HyperVHostRecord } from '@/lib/api/hyperv';
import { usePermissions } from '@/lib/auth/use-permissions';
import { errorTypeForConnectionStatus, connectionStatusKey } from '@/lib/hyperv/presentation';
import {
  ApiErrorAlert,
  DateTimeText,
  Notice,
  QueryState,
  Section,
  Table,
  Val,
  dangerButtonClass,
  primaryButtonClass,
  secondaryButtonClass,
  tdClass,
} from './common';
import { HostFormDialog } from './HostFormDialog';
import { HostOperationButtons, HostOperationResults, useHostOperations } from './host-operations';
import { ConnectionStatusBadge, ErrorExplanation } from './status';

export function hostDetailHref(locale: string, hostId: string, runId?: string | null) {
  const qs = new URLSearchParams({ id: hostId });
  if (runId) qs.set('run', runId);
  return `/${locale}/migration-center/hosts/detail?${qs.toString()}`;
}

export function vmsHref(locale: string, hostId?: string) {
  return hostId
    ? `/${locale}/migration-center/vms?${new URLSearchParams({ hostId }).toString()}`
    : `/${locale}/migration-center/vms`;
}

/** Last error of a host: type + sanitised backend message + what to do. */
export function HostLastError({ host, compact }: { host: HyperVHostRecord; compact?: boolean }) {
  const status = connectionStatusKey(host.connectionStatus);
  if (status === 'ok' || status === 'unknown') return host.lastErrorMessage ? <ErrorExplanation errorType={host.lastErrorType} message={host.lastErrorMessage} compact={compact} /> : <span className="text-gray-400">—</span>;
  return (
    <div className="text-red-800 dark:text-red-300">
      <ErrorExplanation
        errorType={host.lastErrorType ?? errorTypeForConnectionStatus(status)}
        message={host.lastErrorMessage}
        compact={compact}
      />
    </div>
  );
}

export function HostsPanel({ projectId }: { projectId: string }) {
  const t = useTranslations('hyperv');
  const locale = useLocale();
  const qc = useQueryClient();
  const perms = usePermissions();
  const canOperate = perms.can('operateHosts');
  const canDelete = perms.can('deleteHosts');
  const ops = useHostOperations(projectId);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<HyperVHostRecord | null>(null);
  const [toDelete, setToDelete] = useState<HyperVHostRecord | null>(null);

  const query = useQuery({
    queryKey: hypervKeys.hosts(projectId),
    queryFn: () => listHosts(projectId),
  });

  const deleteMutation = useMutation({
    mutationFn: (hostId: string) => deleteHost(hostId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hypervKeys.hosts(projectId) });
      void qc.invalidateQueries({ queryKey: ['hyperv', 'vms'] });
      void qc.invalidateQueries({ queryKey: ['credentials'] });
    },
  });

  const head = [t('hosts.address'), t('hosts.role'), t('hosts.connection'), t('hosts.lastSuccess'), t('hosts.lastError'), t('hosts.vms'), t('hosts.actions')];

  return (
    <Section
      title={t('hosts.title')}
      actions={
        canOperate ? (
          <button type="button" className={primaryButtonClass} onClick={() => { setEditing(null); setFormOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden /> {t('hosts.register')}
          </button>
        ) : undefined
      }
    >
      <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">{t('hosts.subtitle')}</p>
      {!perms.isLoading && !canOperate && <div className="mb-3"><Notice tone="info">{t('common.readOnly')}</Notice></div>}
      {deleteMutation.isError && (
        <div className="mb-3"><ApiErrorAlert error={deleteMutation.error} title={t('hosts.deleteFailed')} /></div>
      )}

      <QueryState query={query} isEmpty={(d) => d.length === 0} emptyMessage={t('hosts.empty')}>
        {(hosts) => (
          <Table head={head}>
            {hosts.map((h) => (
              <Fragment key={h.id}>
                <tr>
                  <td className={tdClass}>
                    <Link href={hostDetailHref(locale, h.id)} className="font-medium text-brand-600 hover:underline dark:text-brand-400">
                      {h.address}
                    </Link>
                    <div className="text-xs text-gray-500">
                      {h.discoveredAt ? <Val value={h.hostname} /> : <span className="italic">{t('hosts.notDiscovered')}</span>}
                    </div>
                    {!h.credentialId && <div className="text-xs text-amber-700 dark:text-amber-300">{t('hosts.noCredential')}</div>}
                  </td>
                  <td className={tdClass}>{t(`role.${h.role}`)}</td>
                  <td className={tdClass}>
                    <ConnectionStatusBadge status={h.connectionStatus} />
                    {h.lastAttemptAt && (
                      <div className="mt-1 text-xs text-gray-500">{t('hosts.lastAttempt')}: <DateTimeText value={h.lastAttemptAt} /></div>
                    )}
                  </td>
                  <td className={tdClass}><DateTimeText value={h.lastSuccessAt} fallback={t('common.never')} /></td>
                  <td className={`${tdClass} max-w-xs`}><HostLastError host={h} compact /></td>
                  <td className={`${tdClass} whitespace-nowrap`}>
                    {h.discoveredAt && typeof h.vmCount === 'number' && typeof h.runningVmCount === 'number' ? (
                      <Link href={vmsHref(locale, h.id)} className="text-brand-600 hover:underline dark:text-brand-400">
                        {t('hosts.vmsValue', { running: h.runningVmCount, total: h.vmCount })}
                      </Link>
                    ) : h.discoveredAt ? (
                      <Link href={vmsHref(locale, h.id)} className="text-brand-600 hover:underline dark:text-brand-400">
                        {t('hosts.viewVms')}
                      </Link>
                    ) : (
                      <Val value={null} fallback="—" />
                    )}
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap gap-1.5">
                      {canOperate && <HostOperationButtons host={h} ops={ops} disabled={false} />}
                      {canOperate && (
                        <button type="button" className={secondaryButtonClass} onClick={() => { setEditing(h); setFormOpen(true); }}>
                          <Pencil className="h-3.5 w-3.5" aria-hidden /> {t('hosts.edit')}
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          className={dangerButtonClass}
                          disabled={deleteMutation.isPending}
                          onClick={() => { deleteMutation.reset(); setToDelete(h); }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t('hosts.delete')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {ops.hasActivity(h.id) && (
                  <tr>
                    <td colSpan={head.length} className="bg-gray-50/60 px-3 py-3 dark:bg-gray-900/40">
                      <HostOperationResults hostId={h.id} ops={ops} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </Table>
        )}
      </QueryState>

      {canOperate && (
        <HostFormDialog open={formOpen} onClose={() => setFormOpen(false)} projectId={projectId} host={editing} />
      )}

      <ConfirmDialog
        open={toDelete !== null}
        title={t('hosts.deleteTitle')}
        description={toDelete ? t('hosts.deleteDescription', { address: toDelete.address }) : ''}
        confirmLabel={t('hosts.deleteConfirm')}
        variant="danger"
        onCancel={() => setToDelete(null)}
        onConfirm={() => { if (toDelete) deleteMutation.mutate(toDelete.id); setToDelete(null); }}
      />
    </Section>
  );
}
