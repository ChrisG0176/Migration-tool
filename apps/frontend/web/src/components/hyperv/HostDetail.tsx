'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { listCredentials } from '@/lib/api/credentials';
import {
  deleteHost,
  getHost,
  hypervKeys,
  listHostRuns,
  listHostSwitches,
  type HyperVHostRecord,
} from '@/lib/api/hyperv';
import { usePermissions } from '@/lib/auth/use-permissions';
import { formatCapacity, formatGb, formatNumber } from '@/lib/hyperv/presentation';
import {
  ApiErrorAlert,
  DateTimeText,
  DefinitionList,
  Notice,
  QueryState,
  Section,
  Table,
  TriState,
  Val,
  dangerButtonClass,
  secondaryButtonClass,
  tdClass,
} from './common';
import { credentialKeys } from './CredentialsPanel';
import { HostFormDialog } from './HostFormDialog';
import { HostLastError, vmsHref } from './HostsPanel';
import { HostOperationButtons, HostOperationResults, useHostOperations } from './host-operations';
import { ConnectionStatusBadge, ErrorExplanation, RunStatusBadge, RunWarnings } from './status';

export function HostDetail({ hostId, highlightRunId }: { hostId: string; highlightRunId?: string | null }) {
  const t = useTranslations('hyperv');
  const locale = useLocale();
  const query = useQuery({ queryKey: hypervKeys.host(hostId), queryFn: () => getHost(hostId) });

  return (
    <div className="space-y-6">
      <Link href={`/${locale}/migration-center/hosts`} className="inline-flex items-center gap-1 text-sm text-brand-600 hover:underline dark:text-brand-400">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t('detail.back')}
      </Link>
      <QueryState query={query}>
        {(host) => <HostDetailBody host={host} highlightRunId={highlightRunId} />}
      </QueryState>
    </div>
  );
}

function HostDetailBody({ host, highlightRunId }: { host: HyperVHostRecord; highlightRunId?: string | null }) {
  const t = useTranslations('hyperv');
  const locale = useLocale();
  const router = useRouter();
  const qc = useQueryClient();
  const perms = usePermissions();
  const canOperate = perms.can('operateHosts');
  const canDelete = perms.can('deleteHosts');
  const ops = useHostOperations(host.migrationProjectId);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const credentialsQuery = useQuery({
    queryKey: credentialKeys.list(host.migrationProjectId),
    queryFn: () => listCredentials(host.migrationProjectId),
    enabled: perms.can('listCredentials') && !!host.credentialId,
  });
  const credential = credentialsQuery.data?.find((c) => c.id === host.credentialId);

  const deleteMutation = useMutation({
    mutationFn: () => deleteHost(host.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hypervKeys.hosts(host.migrationProjectId) });
      void qc.invalidateQueries({ queryKey: ['hyperv', 'vms'] });
      router.push(`/${locale}/migration-center/hosts`);
    },
  });

  const discovered = !!host.discoveredAt;
  const cap = host.capabilities ?? {};
  const gb = (v: number | null | undefined) => formatGb(v, locale);
  const n = (v: number | null | undefined) => formatNumber(v, locale, 0);
  const list = (v: string[] | undefined) => (v && v.length > 0 ? v.join(', ') : null);

  return (
    <>
      <Section
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="text-lg">{host.address}</span>
            <ConnectionStatusBadge status={host.connectionStatus} />
            <span className="text-xs font-normal text-gray-500">{t(`role.${host.role}`)}</span>
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-1.5">
            {canOperate && <HostOperationButtons host={host} ops={ops} disabled={false} />}
            <Link href={vmsHref(locale, host.id)} className={secondaryButtonClass}>{t('hosts.viewVms')}</Link>
            {canOperate && (
              <button type="button" className={secondaryButtonClass} onClick={() => setEditOpen(true)}>
                <Pencil className="h-3.5 w-3.5" aria-hidden /> {t('hosts.edit')}
              </button>
            )}
            {canDelete && (
              <button type="button" className={dangerButtonClass} onClick={() => { deleteMutation.reset(); setConfirmDelete(true); }} disabled={deleteMutation.isPending}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t('hosts.delete')}
              </button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          {deleteMutation.isError && <ApiErrorAlert error={deleteMutation.error} title={t('hosts.deleteFailed')} />}
          <HostOperationResults hostId={host.id} ops={ops} />
          {host.connectionStatus !== 'ok' && host.connectionStatus !== 'unknown' && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/40">
              <HostLastError host={host} />
            </div>
          )}
          <DefinitionList
            items={[
              { label: t('detail.scheme'), value: host.winrmScheme.toUpperCase() },
              { label: t('detail.port'), value: host.winrmPort },
              { label: t('detail.verifyCert'), value: host.winrmScheme === 'https' ? <TriState value={host.verifyCert} /> : t('common.notApplicable') },
              {
                label: t('detail.credential'),
                value: !host.credentialId ? t('hosts.noCredential')
                  : credential ? `${credential.name} (${credential.domain ? `${credential.domain}\\` : ''}${credential.username})`
                    : <span className="font-mono text-xs">{host.credentialId}</span>,
              },
              { label: t('hosts.lastAttempt'), value: <DateTimeText value={host.lastAttemptAt} fallback={t('common.never')} /> },
              { label: t('hosts.lastSuccess'), value: <DateTimeText value={host.lastSuccessAt} fallback={t('common.never')} /> },
            ]}
          />
          {host.winrmScheme === 'http' && <Notice tone="warning">{t('form.httpWarning')}</Notice>}
          {host.winrmScheme === 'https' && !host.verifyCert && <Notice tone="warning">{t('form.verifyCertOffWarning')}</Notice>}
        </div>
      </Section>

      <Section title={t('detail.inventory')}>
        {!discovered ? (
          <Notice tone="info">{t('detail.notDiscoveredYet')}</Notice>
        ) : (
          <DefinitionList
            items={[
              { label: t('hosts.hostname'), value: <Val value={host.hostname} /> },
              { label: t('detail.fqdn'), value: <Val value={host.fqdn} /> },
              { label: t('detail.ipAddress'), value: <Val value={host.ipAddress} /> },
              { label: t('detail.os'), value: <Val value={host.osVersion} /> },
              { label: t('detail.osBuild'), value: <Val value={host.osBuild} /> },
              { label: t('detail.hypervVersion'), value: <Val value={host.hypervVersion} /> },
              { label: t('detail.cpuModel'), value: <Val value={host.cpuModel} /> },
              {
                label: t('detail.cpuTopology'),
                value: t('detail.cpuTopologyValue', {
                  sockets: n(host.cpuSockets) ?? '?',
                  cores: n(host.cpuCoresPerSocket) ?? '?',
                  logical: n(host.cpuLogicalProcessors) ?? '?',
                }),
              },
              {
                label: t('detail.ram'),
                value: t('detail.ramValue', {
                  free: gb(host.freeRamGb) ?? t('common.unknown'),
                  total: gb(host.totalRamGb) ?? t('common.unknown'),
                }),
              },
              { label: t('detail.numa'), value: <Val value={n(host.numaNodes)} /> },
              { label: t('detail.cluster'), value: <Val value={host.clusterName} fallback={t('common.none')} /> },
              { label: t('detail.discoveredAt'), value: <DateTimeText value={host.discoveredAt} /> },
            ]}
          />
        )}
      </Section>

      {discovered && (
        <Section title={t('detail.capabilities')}>
          <DefinitionList
            items={[
              { label: t('detail.liveMigration'), value: <TriState value={cap.liveMigrationEnabled} /> },
              { label: t('detail.liveMigrationAuth'), value: <Val value={cap.liveMigrationAuthType} /> },
              { label: t('detail.maxLiveMigrations'), value: <Val value={n(cap.maxSimultaneousLiveMigrations)} /> },
              { label: t('detail.useAnyNetwork'), value: <TriState value={cap.useAnyNetworkForMigration} /> },
              { label: t('detail.migrationNetworks'), value: <Val value={list(cap.migrationNetworks)} fallback={t('common.none')} /> },
              { label: t('detail.supportedConfigVersions'), value: <Val value={list(cap.supportedVmConfigVersions)} /> },
              { label: t('detail.defaultConfigVersion'), value: <Val value={cap.defaultVmConfigVersion} /> },
              { label: t('detail.defaultVmPath'), value: <Val value={cap.defaultVirtualMachinePath} /> },
              { label: t('detail.defaultVhdPath'), value: <Val value={cap.defaultVirtualHardDiskPath} /> },
            ]}
          />
        </Section>
      )}

      {discovered && (
        <Section title={t('detail.storage')}>
          {(host.storagePools ?? []).length === 0 ? (
            <p className="text-sm text-gray-500">{t('detail.storageEmpty')}</p>
          ) : (
            <Table head={[t('detail.storageName'), t('detail.storagePath'), t('detail.storageType'), t('detail.capacityTotal'), t('detail.capacityFree'), t('detail.capacityUsed')]}>
              {(host.storagePools ?? []).map((s, i) => {
                const c = formatCapacity(s.freeGb, s.totalGb, locale);
                return (
                  <tr key={`${s.path}-${i}`}>
                    <td className={tdClass}>{s.name}</td>
                    <td className={`${tdClass} font-mono text-xs`}>{s.path}</td>
                    <td className={tdClass}>{s.type}</td>
                    <td className={tdClass}><Val value={c.total} /></td>
                    <td className={tdClass}><Val value={c.free} /></td>
                    <td className={tdClass}>
                      {c.usedPercent === null ? <Val value={null} /> : (
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-24 rounded bg-gray-200 dark:bg-gray-700" aria-hidden>
                            <div className={clsx('h-2 rounded', c.usedPercent > 90 ? 'bg-red-500' : c.usedPercent > 75 ? 'bg-amber-500' : 'bg-brand-600')} style={{ width: `${c.usedPercent}%` }} />
                          </div>
                          <span className="text-xs">{c.usedPercent}%</span>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Section>
      )}

      {discovered && <SwitchesSection hostId={host.id} />}

      <RunHistorySection hostId={host.id} highlightRunId={highlightRunId} />

      {canOperate && <HostFormDialog open={editOpen} onClose={() => setEditOpen(false)} projectId={host.migrationProjectId} host={host} />}
      <ConfirmDialog
        open={confirmDelete}
        title={t('hosts.deleteTitle')}
        description={t('hosts.deleteDescription', { address: host.address })}
        confirmLabel={t('hosts.deleteConfirm')}
        variant="danger"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => { setConfirmDelete(false); deleteMutation.mutate(); }}
      />
    </>
  );
}

function SwitchesSection({ hostId }: { hostId: string }) {
  const t = useTranslations('hyperv');
  const query = useQuery({ queryKey: hypervKeys.hostSwitches(hostId), queryFn: () => listHostSwitches(hostId) });
  return (
    <Section title={t('detail.switches')}>
      <QueryState query={query} isEmpty={(d) => d.length === 0} emptyMessage={t('detail.switchesEmpty')}>
        {(switches) => (
          <Table head={[t('detail.switchName'), t('detail.switchType'), t('detail.netAdapter'), t('detail.allowMgmtOs'), t('detail.bandwidthMode')]}>
            {switches.map((s) => (
              <tr key={s.id}>
                <td className={`${tdClass} font-medium`}>{s.name}</td>
                <td className={tdClass}>{s.switchType}</td>
                <td className={tdClass}><Val value={s.netAdapterDescription} fallback={s.switchType === 'External' ? undefined : '—'} /></td>
                <td className={tdClass}><TriState value={s.allowManagementOs} /></td>
                <td className={tdClass}><Val value={s.bandwidthReservationMode} /></td>
              </tr>
            ))}
          </Table>
        )}
      </QueryState>
    </Section>
  );
}

function RunHistorySection({ hostId, highlightRunId }: { hostId: string; highlightRunId?: string | null }) {
  const t = useTranslations('hyperv');
  const query = useQuery({ queryKey: hypervKeys.hostRuns(hostId), queryFn: () => listHostRuns(hostId) });
  return (
    <Section title={t('run.history')}>
      <QueryState query={query} isEmpty={(d) => d.length === 0} emptyMessage={t('run.historyEmpty')}>
        {(runs) => (
          <Table head={[t('run.status'), t('run.trigger'), t('run.queuedAt'), t('run.finishedAt'), t('run.vmCount'), t('run.error'), t('run.warnings'), t('run.actor')]}>
            {runs.map((r) => {
              const highlighted = r.id === highlightRunId;
              return (
                <tr key={r.id} id={`run-${r.id}`} className={clsx(highlighted && 'bg-brand-50 dark:bg-brand-900/20')}>
                  <td className={tdClass}>
                    <RunStatusBadge status={r.status} />
                    {highlighted && <div className="mt-1 text-xs font-medium text-brand-700 dark:text-brand-300">{t('run.highlighted')}</div>}
                  </td>
                  <td className={tdClass}>{['manual', 'scheduled', 'test-connection'].includes(r.trigger) ? t(`runTrigger.${r.trigger}`) : r.trigger}</td>
                  <td className={tdClass}><DateTimeText value={r.queuedAt} /></td>
                  <td className={tdClass}><DateTimeText value={r.finishedAt} fallback="—" /></td>
                  <td className={tdClass}><Val value={r.vmCount} fallback="—" /></td>
                  <td className={`${tdClass} max-w-xs`}>
                    {r.errorType || r.errorMessage ? <ErrorExplanation errorType={r.errorType} message={r.errorMessage} compact /> : '—'}
                  </td>
                  <td className={`${tdClass} max-w-xs`}><RunWarnings warnings={r.warnings} /></td>
                  <td className={`${tdClass} text-xs`}><Val value={r.actorId} fallback="—" /></td>
                </tr>
              );
            })}
          </Table>
        )}
      </QueryState>
    </Section>
  );
}
